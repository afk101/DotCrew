#!/bin/bash
set -euo pipefail

# 使用 LaunchAgent 在当前用户的图形登录会话运行，程序和日志放在固定位置。
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/dot-approval" && pwd)"
support_dir="$HOME/Library/Application Support/call-dot-subagent"
agent_dir="$HOME/Library/LaunchAgents"
template="$source_dir/LaunchAgent.plist"
label="$(/usr/libexec/PlistBuddy -c 'Print :Label' "$template")"
domain="gui/$(id -u)"
agent="$domain/$label"
plist="$agent_dir/$label.plist"
executable="$support_dir/dot-approval-watcher"
log="$support_dir/approval-watcher.log"
web_template="$source_dir/ChromeLaunchAgent.plist"
web_label="$(/usr/libexec/PlistBuddy -c 'Print :Label' "$web_template")"
web_agent="$domain/$web_label"
web_plist="$agent_dir/$web_label.plist"
web_launcher="$support_dir/start-dot-chrome.sh"
web_log="$support_dir/web-chrome.log"
chrome_dir="$HOME/Library/Application Support/Google/Chrome"

compile() {
    # 回归检查与监听器链接同一套审批代码，只有可执行文件入口不同。
    xcrun swiftc -O -warnings-as-errors "$source_dir/Config.swift" "$source_dir/Target.swift" \
        "$source_dir/ApprovalCards.swift" "$source_dir/Watcher.swift" "${2:-$source_dir/main.swift}" -o "$1"
}

unload() {
    local target="${1:-$agent}"
    if launchctl print "$target" >/dev/null 2>&1; then
        launchctl bootout "$target"
    fi
}

install_agent() (
    # 先编译并校验替换文件，成功后再停旧任务。plist 在同一目录中原子替换。
    launchctl print "$domain" >/dev/null
    mkdir -p "$support_dir" "$agent_dir"
    staged_dir=""
    staged_plist=""
    trap '[[ -z "$staged_dir" ]] || rm -rf -- "$staged_dir"; [[ -z "$staged_plist" ]] || rm -f -- "$staged_plist"' EXIT
    staged_dir="$(mktemp -d "$support_dir/.install.XXXXXX")"
    staged_binary="$staged_dir/dot-approval-watcher"
    staged_plist="$(mktemp "$agent_dir/.$label.XXXXXX")"
    compile "$staged_binary"
    cp "$template" "$staged_plist"
    plutil -replace 'ProgramArguments.0' -string "$executable" "$staged_plist"
    plutil -replace StandardOutPath -string "$log" "$staged_plist"
    plutil -replace StandardErrorPath -string "$log" "$staged_plist"
    plutil -lint "$staged_plist"
    # 固定编译产物名。重复安装相同版本时保留原文件、授权和正在运行的进程。
    if cmp -s "$staged_binary" "$executable" && cmp -s "$staged_plist" "$plist" &&
        launchctl print "$agent" >/dev/null 2>&1; then
        printf '已注册相同版本 %s，保留当前服务。\n' "$label"
        exit 0
    fi
    unload
    if ! cmp -s "$staged_binary" "$executable"; then
        mv -f -- "$staged_binary" "$executable"
    fi
    mv -f -- "$staged_plist" "$plist"
    launchctl enable "$agent"
    launchctl bootstrap "$domain" "$plist"
    printf '已注册 %s\n辅助功能授权目标：%s\n日志：%s\n' "$label" "$executable" "$log"
)

install_web_agent() (
    launchctl print "$domain" >/dev/null
    # 只取 Chrome 记录的最近使用资料名称。登录态由同一份 Chrome 资料直接提供。
    if ! profile="$(plutil -extract profile.last_used raw -expect string -o - "$chrome_dir/Local State" 2>/dev/null)" ||
        [[ -z "$profile" || "$profile" == */* || "$profile" == . || "$profile" == .. || ! -d "$chrome_dir/$profile" ]]; then
        printf '找不到现有的 Chrome 资料。请先用常用资料打开一次 Chrome。\n' >&2
        exit 1
    fi

    mkdir -p "$support_dir" "$agent_dir"
    staged_launcher=""
    staged_plist=""
    trap '[[ -z "$staged_launcher" ]] || rm -f -- "$staged_launcher"; [[ -z "$staged_plist" ]] || rm -f -- "$staged_plist"' EXIT
    staged_launcher="$(mktemp "$support_dir/.start-dot-chrome.XXXXXX")"
    staged_plist="$(mktemp "$agent_dir/.$web_label.XXXXXX")"
    cp "$source_dir/StartChrome.sh" "$staged_launcher"
    cp "$web_template" "$staged_plist"
    plutil -replace 'ProgramArguments.1' -string "$web_launcher" "$staged_plist"
    plutil -replace 'ProgramArguments.2' -string "$chrome_dir/$profile" "$staged_plist"
    plutil -replace StandardErrorPath -string "$web_log" "$staged_plist"
    plutil -lint "$staged_plist"

    # 先准备好启动脚本和配置，再替换旧服务。重复安装相同配置时继续用原服务。
    if cmp -s "$staged_launcher" "$web_launcher" && cmp -s "$staged_plist" "$web_plist" &&
        launchctl print "$web_agent" >/dev/null 2>&1; then
        printf 'Chrome 后台启动服务已使用资料 %s。\n' "$profile"
        exit 0
    fi
    unload "$web_agent"
    mv -f -- "$staged_launcher" "$web_launcher"
    mv -f -- "$staged_plist" "$web_plist"
    launchctl enable "$web_agent"
    launchctl bootstrap "$domain" "$web_plist"
    printf '已注册 %s\nChrome 资料：%s\n错误日志：%s\n' "$web_label" "$profile" "$web_log"
)

umask 077
case "${1:-}" in
    install)
        install_agent
        ;;
    install-web)
        install_web_agent
        ;;
    status-web)
        launchctl print "$web_agent"
        ;;
    pause-web)
        # 暂停 Chrome 的自动唤醒。Chrome 运行时，扩展可继续检查网页。
        launchctl disable "$web_agent"
        unload "$web_agent"
        printf '已暂停 Chrome 后台启动。\n'
        ;;
    check)
        if [[ -x "$executable" ]]; then
            exec "$executable" --check
        fi
        scratch="$(mktemp -d "${TMPDIR:-/tmp}/dot-approval-check.XXXXXX")"
        trap 'rm -rf -- "$scratch"' EXIT
        compile "$scratch/dot-approval-watcher"
        "$scratch/dot-approval-watcher" --check
        ;;
    status)
        launchctl print "$agent"
        ;;
    pause)
        # 切换到网页流程时停止桌面监听。保留已登记的配置，install 可以重新启用。
        launchctl disable "$agent"
        unload
        printf '桌面监听已暂停，登录自启已停用。\n'
        ;;
    refresh-web)
        # 网页重载使用独立入口。编译到临时目录，复用系统自带的 Chrome 脚本接口。
        scratch="$(mktemp -d "${TMPDIR:-/tmp}/dot-web-refresh.XXXXXX")"
        trap 'rm -rf -- "$scratch"' EXIT
        xcrun swiftc -O -warnings-as-errors "$source_dir/Config.swift" "$source_dir/WebRefresh.swift" -o "$scratch/refresh"
        "$scratch/refresh"
        ;;
    test)
        # 默认只读合成快照。--ui 额外运行独立的后台测试 App，结束时关闭它。
        scratch="$(mktemp -d "${TMPDIR:-/tmp}/dot-approval-test.XXXXXX")"
        fixture_pid=""
        trap '[[ -z "$fixture_pid" ]] || kill "$fixture_pid" 2>/dev/null || true; rm -rf -- "$scratch"' EXIT
        tests="$source_dir/../../tests/dot-approval"
        compile "$scratch/test" "$tests/main.swift"
        if [[ "${2:-}" == --ui ]]; then
            bundle="$scratch/Fixture.app/Contents"
            mkdir -p "$bundle/MacOS"
            plutil -create xml1 "$bundle/Info.plist"
            plutil -insert CFBundleIdentifier -string local.call-dot-subagent.approval-fixture "$bundle/Info.plist"
            plutil -insert CFBundleExecutable -string fixture "$bundle/Info.plist"
            plutil -insert CFBundlePackageType -string APPL "$bundle/Info.plist"
            plutil -insert LSUIElement -bool YES "$bundle/Info.plist"
            xcrun swiftc -O -warnings-as-errors "$tests/Fixture.swift" -o "$bundle/MacOS/fixture"
            "$bundle/MacOS/fixture" &
            fixture_pid=$!
            "$scratch/test" --ui "$fixture_pid"
        else
            "$scratch/test"
        fi
        ;;
    uninstall)
        unload
        rm -f -- "$plist"
        printf '已停止监听并取消登录自启。\n'
        ;;
    *)
        printf '用法：%s {check|install|status|pause|install-web|status-web|pause-web|refresh-web|test|uninstall}\n' "$0" >&2
        exit 2
        ;;
esac
